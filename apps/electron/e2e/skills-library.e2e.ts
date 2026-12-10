/**
 * SAG-03 (#439), the desktop half: the organisation's Skills Library with the real app, against a stand-in for
 * platform-api on 127.0.0.1 (support/fake-specs-cloud.ts for HND-06's sign-in and HND-01's `whoami`, plus, served here,
 * `GET /api/v1/orgs/:orgId/me/library-skills`, the bundle route's redirect and the signed address it names).
 *
 * - Signed in (Settings → Account → Nexgile Cloud, the fake browser approving), the app syncs the organisation's
 *   library: Settings → Skills → Organisation skills lists Acme Dev with release-notes, the skill loads with source
 *   `org` (its page: "Organisation: Acme Dev's Skills Library"), and the bundle was downloaded from the signed address
 *   without the account's token.
 * - The workspace skill house-style's page shows **Publish to Acme Dev**, with no axe violation at FAILING_IMPACTS;
 *   pressing it sends the folder as a tar (the stand-in reads it) and the page says "Version 1 is waiting for review".
 * - A new version in the library arrives with **Sync now**.
 * - Signing the computer out of the cloud removes the library entry at once, and its checkouts at the next start.
 *
 * Linux only, like work-items.e2e.ts (the fake browser and the cloud sign-in are checked by hand elsewhere).
 */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { FAILING_IMPACTS, formatViolations, scanAccessibility } from './support/axe'
import { fakeBrowser } from './support/fake-browser'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { FAKE_ORG, FakeSpecsCloud, startFakeSpecsCloud, type ServedFakeSpecsCloud } from './support/fake-specs-cloud'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { packLibraryBundle, readLibraryBundle } from '../../../packages/shared/src/skills/library-bundle'

test.skip(process.platform !== 'linux', 'Linux only, like work-items.e2e.ts: the fake browser signs in the cloud account')

const enc = new TextEncoder()
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

function bundleOf(name: string, description: string): Uint8Array {
  return packLibraryBundle(name, [{ path: 'SKILL.md', bytes: enc.encode(`---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\nFollow the steps.\n`) }])
}

interface LibraryVersion { skillId: string; name: string; version: number; bytes: Uint8Array }

/** HND-03's fake cloud plus the Skills Library's routes. */
class FakeLibraryCloud extends FakeSpecsCloud {
  library: LibraryVersion[] = []
  readonly requests: Array<{ path: string; authorization: string | null }> = []
  readonly published: Array<{ source: string | null; contentType: string | null; key: string | null; bytes: Uint8Array }> = []

  listing() {
    const skills = this.library.map(s => ({ skillId: s.skillId, name: s.name, version: s.version, sha256: sha256(s.bytes), sizeBytes: s.bytes.length }))
    return { revision: sha256(enc.encode(skills.map(s => `${s.name}:${s.sha256}`).sort().join('\n'))), skills }
  }

  override async handle(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const path = url.pathname
    const isLibrary = path.includes('/library-skills') || path.includes('/skills') || path.startsWith('/objects/')
    if (isLibrary) this.requests.push({ path, authorization: request.headers.get('authorization') })
    const signedIn = (request.headers.get('authorization') ?? '').startsWith('Bearer ngat_api_')
    const unauthenticated = () => Response.json({ error: { code: 'unauthenticated', message: 'Sign in.', requestId: 'r-1' } }, { status: 401 })

    if (path === `/api/v1/orgs/${FAKE_ORG.id}/me/library-skills` && request.method === 'GET') {
      return signedIn ? Response.json(this.listing()) : unauthenticated()
    }
    const bundle = new RegExp(`^/api/v1/orgs/${FAKE_ORG.id}/skills/([^/]+)/versions/(\\d+)/bundle$`).exec(path)
    if (bundle && request.method === 'GET') {
      if (!signedIn) return unauthenticated()
      return new Response(null, { status: 302, headers: { location: `${this.address}/objects/skill_bundle/${bundle[1]}-${bundle[2]}?signature=e2e` } })
    }
    const object = /^\/objects\/skill_bundle\/(.+)-(\d+)$/.exec(path)
    if (object) {
      const found = this.library.find(s => s.skillId === object[1] && s.version === Number(object[2]))
      return found ? new Response(new Uint8Array(found.bytes), { headers: { 'content-type': 'application/x-tar' } }) : new Response('gone', { status: 404 })
    }
    if (path === `/api/v1/orgs/${FAKE_ORG.id}/skills` && request.method === 'POST') {
      if (!signedIn) return unauthenticated()
      const bytes = new Uint8Array(await request.arrayBuffer())
      this.published.push({ source: url.searchParams.get('source'), contentType: request.headers.get('content-type'), key: request.headers.get('idempotency-key'), bytes })
      const read = readLibraryBundle(bytes)
      const now = new Date().toISOString()
      const skillId = randomUUID()
      return Response.json({
        skill: {
          id: skillId, orgId: FAKE_ORG.id, name: read.name, description: read.description, state: 'active', forEveryone: false,
          createdBy: null, createdAt: now, latestVersion: 1, approvedVersion: null, pendingVersions: 1, installedForMe: false, workspaceInstalls: 0,
        },
        version: {
          skillId, version: 1, sha256: sha256(bytes), sizeBytes: bytes.length, fileCount: read.files.length,
          scan: { files: read.files.length, bytes: read.unpackedBytes, counts: { high: 0, medium: 0, low: 0 }, findings: [], truncated: false, level: 'block-high' },
          review: 'pending', reviewedBy: null, reviewedAt: null, publishedBy: null,
          publishedFrom: { kind: 'desktop', source: url.searchParams.get('source') ?? 'workspace' }, publishedAt: now,
        },
      }, { status: 201 })
    }
    return super.handle(request)
  }
}

let served: ServedFakeSpecsCloud
let cloud: FakeLibraryCloud
let llm: FakeLlmServer

test.beforeEach(async () => {
  cloud = new FakeLibraryCloud()
  served = await startFakeSpecsCloud(cloud)
  llm = await startFakeLlmServer({ reply: 'ok' })
})

test.afterEach(async () => {
  await llm.close()
  await served.close()
})

async function openLink(app: ElectronApplication, url: string): Promise<void> {
  await app.evaluate(({ app: electronApp }, link) => {
    electronApp.emit('second-instance', { preventDefault: () => {} }, [process.execPath, link], process.cwd(), {})
  }, url)
}

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

/** Another page of the Settings dialog while it is open. */
async function switchSettingsPage(window: Page, pageName: string): Promise<void> {
  await window.getByRole('dialog').getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: pageName, exact: true }).click()
}

function workspaceRoot(configDir: string): string {
  return JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')).workspaces[0].rootPath as string
}

const RELEASE_NOTES_ID = '01936f3c-0000-7000-8000-00000000e2e1'
const LIBRARY_FOLDER = `library-${FAKE_ORG.id}`

test('SAG-03: a signed-in desktop loads its organisation\'s Skills Library, publishes a skill, and forgets the library at sign-out', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  cloud.library = [{ skillId: RELEASE_NOTES_ID, name: 'release-notes', version: 1, bytes: bundleOf('release-notes', 'How Acme writes release notes (LIBRARY-V1).') }]
  const browser = fakeBrowser(profile.home)
  const orgSkillsRoot = join(profile.configDir, 'org-skills')

  const first = await launch({ env: { ...browser.env, NEXGILE_CLOUD_URL: served.address } })
  let { app, window } = first
  await completeOnboardingWithFakeLlm(window, llm)

  // A workspace skill to publish
  const houseStyle = join(workspaceRoot(profile.configDir), 'skills', 'house-style')
  mkdirSync(houseStyle, { recursive: true })
  writeFileSync(join(houseStyle, 'SKILL.md'), '---\nname: house-style\ndescription: Our house style for API errors.\n---\n\n# House style\n')
  writeFileSync(join(houseStyle, 'examples.md'), '# Examples\n')

  // Sign in: the library syncs at once
  await openSettingsPage(window, 'Account')
  const section = window.getByTestId('cloud-section')
  await section.getByTestId('cloud-sign-in').click()
  await expect(section.getByTestId('cloud-status')).toContainText('Signed in as', { timeout: 30_000 })
  await expect.poll(() => existsSync(join(orgSkillsRoot, LIBRARY_FOLDER, 'state.json')), { timeout: 30_000, message: 'the library entry synced' }).toBe(true)
  const listed = cloud.requests.filter(r => r.path.endsWith('/me/library-skills'))
  expect(listed.length).toBeGreaterThan(0)
  expect(listed.every(r => r.authorization?.startsWith('Bearer ngat_api_'))).toBe(true)
  const download = cloud.requests.find(r => r.path.startsWith('/objects/skill_bundle/'))
  expect(download, 'the bundle was downloaded from the signed address').toBeTruthy()
  expect(download!.authorization, 'without the account\'s token').toBeNull()

  // Settings → Skills → Organisation skills: Acme Dev's library with release-notes, loaded with source org
  await switchSettingsPage(window, 'Skills')
  const entry = window.getByTestId('org-skills-repositories').locator(`[data-org-library="${FAKE_ORG.name}"]`)
  await expect(entry).toHaveAttribute('data-org-status', 'ok', { timeout: 30_000 })
  await expect(entry).toContainText('Skills Library')
  await expect(entry.locator('[data-org-skills]')).toHaveText('Skills: release-notes')
  await expect(window.getByTestId('org-skills-list').locator('[data-skill-row="release-notes"]')).toBeVisible()
  await screenshot(window, 'sag03-desktop-settings-library')
  await closeSettings(window)

  await openLink(app, 'nexgilecode://skills/skill/release-notes')
  await expect(window.getByText(`Organisation: ${FAKE_ORG.name}'s Skills Library`)).toBeVisible({ timeout: 15_000 })
  await expect(window.getByText('How Acme writes release notes (LIBRARY-V1).').first()).toBeVisible()
  // A library skill is not published again from here
  await expect(window.getByTestId('skill-publish')).toHaveCount(0)

  // Publish to organisation from the workspace skill's page
  await openLink(app, 'nexgilecode://skills')
  await expect(window.getByText('house-style').first()).toBeVisible({ timeout: 30_000 })
  await openLink(app, 'nexgilecode://skills/skill/house-style')
  const publish = window.getByTestId('skill-publish')
  await expect(publish.getByTestId('skill-publish-button')).toHaveText(`Publish to ${FAKE_ORG.name}`, { timeout: 15_000 })
  const violations = (await scanAccessibility(window)).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
  expect(violations, formatViolations(violations)).toEqual([])
  await publish.getByTestId('skill-publish-button').click()
  await expect(publish.getByTestId('skill-publish-result')).toHaveText(`Version 1 is waiting for review in ${FAKE_ORG.name}'s Skills Library.`, { timeout: 30_000 })
  expect(cloud.published).toHaveLength(1)
  expect(cloud.published[0]).toMatchObject({ source: 'workspace', contentType: 'application/x-tar' })
  expect(cloud.published[0]!.key).toMatch(/^[0-9a-f-]{36}$/)
  const sent = readLibraryBundle(cloud.published[0]!.bytes)
  expect(sent.name).toBe('house-style')
  expect(sent.files.map(f => f.path)).toEqual(['SKILL.md', 'examples.md'])
  await screenshot(window, 'sag03-desktop-publish')

  // A new version in the library: Sync now brings it
  cloud.library = [{ skillId: RELEASE_NOTES_ID, name: 'release-notes', version: 2, bytes: bundleOf('release-notes', 'How Acme writes release notes (LIBRARY-V2).') }]
  await openSettingsPage(window, 'Skills')
  await window.getByTestId('org-skills-sync').click()
  await expect(window.getByTestId('org-skills-sync')).toHaveText('Sync now', { timeout: 60_000 })
  await expect(entry.locator('[data-org-change]')).toContainText('release-notes', { timeout: 30_000 })
  await closeSettings(window)
  await openLink(app, 'nexgilecode://skills/skill/release-notes')
  await expect(window.getByText('How Acme writes release notes (LIBRARY-V2).').first()).toBeVisible({ timeout: 15_000 })

  // Sign the computer out: the entry goes at once
  await openSettingsPage(window, 'Account')
  await section.getByTestId('cloud-sign-out-account').click()
  await expect(section.getByTestId('cloud-sign-in')).toBeVisible({ timeout: 30_000 })
  await switchSettingsPage(window, 'Skills')
  await expect(window.getByTestId('org-skills-repositories').locator('[data-org-library]')).toHaveCount(0, { timeout: 30_000 })
  await expect(window.getByTestId('org-skills-list').locator('[data-skill-row="release-notes"]')).toHaveCount(0)
  expect(existsSync(join(orgSkillsRoot, LIBRARY_FOLDER))).toBe(true)
  expect(first.pageErrors).toEqual([])
  await app.close()

  // The next start: its checkouts are gone
  ;({ app, window } = await launch({ env: { ...browser.env, NEXGILE_CLOUD_URL: served.address } }))
  await expect.poll(() => existsSync(join(orgSkillsRoot, LIBRARY_FOLDER)), { timeout: 30_000, message: 'the library checkouts are removed at the next start' }).toBe(false)
  expect(readdirSync(orgSkillsRoot).filter(name => name.startsWith('library-'))).toEqual([])
})
