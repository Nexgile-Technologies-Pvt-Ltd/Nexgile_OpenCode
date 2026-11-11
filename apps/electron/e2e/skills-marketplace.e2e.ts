/**
 * SKL-01 (#178): the Skills Marketplace.
 *
 * GitHub (API and raw files) and Smithery are faked by one local HTTP server
 * (NEXGILE_GITHUB_API_URL, NEXGILE_GITHUB_RAW_URL, NEXGILE_SMITHERY_REGISTRY_URL),
 * so the test is hermetic. It checks:
 * - the command palette and the Skills list's "Browse Marketplace" open it;
 * - Official lists the Anthropic and Vercel skills with Official badges, author and source,
 *   and an installed skill shows Installed (Workspace);
 * - search and Load more;
 * - Community lists Smithery and GitHub with the "not reviewed" notice and Verified badges,
 *   leaving out what Official already lists;
 * - with GitHub rate-limited, the list says so and shows the reset time (or "Try again later"
 *   when GitHub gives none);
 * - Installed lists the workspace's skills;
 * - a GitHub token is saved to the credential store and sent to GitHub.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { setUpFakeModel } from './support/chat'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok' })
})

test.afterEach(async () => {
  await llm.close()
})

const RESET_SECONDS = Math.floor(Date.UTC(2031, 0, 15, 9, 41) / 1000)

function skillMd(name: string, description: string, extra = ''): string {
  return `---\nname: ${name}\ndescription: ${description}\n${extra}---\n\n# ${name}\n`
}

const COLLECTIONS: Record<string, Record<string, string>> = {
  'anthropics/skills': {
    'skills/pdf/SKILL.md': skillMd('pdf', 'Read, merge and fill PDF files', 'license: Complete terms in LICENSE.txt\n'),
    'skills/frontend-design/SKILL.md': skillMd('frontend-design', 'Build distinctive web interfaces'),
    ...Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`skills/bulk-${String(i).padStart(2, '0')}/SKILL.md`, skillMd(`bulk-${String(i).padStart(2, '0')}`, 'Bulk test skill')])),
  },
  'vercel-labs/agent-skills': {
    'skills/react-best-practices/SKILL.md': skillMd('react-best-practices', 'React and Next.js performance rules', 'license: MIT\nmetadata:\n  author: vercel\n'),
  },
}

const SMITHERY = [
  { namespace: 'anthropics', slug: 'pdf', displayName: 'pdf', description: 'PDF tools (listed on Smithery too)', gitUrl: 'https://github.com/anthropics/skills/tree/main/skills/pdf', verified: true, externalStars: 900 },
  { namespace: 'acme', slug: 'release-notes', displayName: 'Release Notes Writer', description: 'Writes release notes from merged PRs', gitUrl: 'https://github.com/acme/skills/tree/main/release-notes', verified: true, externalStars: 120 },
  { namespace: 'someone', slug: 'meeting-notes', displayName: 'meeting-notes', description: 'Turns transcripts into notes', gitUrl: 'https://github.com/someone/meeting-notes', verified: false },
]

const GITHUB_REPOS = [
  { full_name: 'anthropics/skills', html_url: 'https://github.com/anthropics/skills', description: 'Anthropic skills', stargazers_count: 60000, owner: { login: 'anthropics' } },
  { full_name: 'octo/agent-kit', html_url: 'https://github.com/octo/agent-kit', description: 'A set of agent skills for reviews', stargazers_count: 40, owner: { login: 'octo' }, license: { spdx_id: 'MIT' } },
]

interface FakeCatalogs {
  url: string
  /** 'no_reset': spent, with no reset time in the answer (SKL-01-16) */
  githubRateLimited: boolean | 'no_reset'
  requests: Array<{ path: string; headers: IncomingHttpHeaders }>
  close(): Promise<void>
}

async function startFakeCatalogs(): Promise<FakeCatalogs> {
  const state: FakeCatalogs = { url: '', githubRateLimited: false, requests: [], close: async () => {} }
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    state.requests.push({ path: url.pathname + url.search, headers: req.headers })
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', Connection: 'close', ...headers })
      res.end(JSON.stringify(body))
    }
    if (url.pathname.startsWith('/api/') && state.githubRateLimited) {
      return json(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', ...(state.githubRateLimited === 'no_reset' ? {} : { 'x-ratelimit-reset': String(RESET_SECONDS) }) })
    }
    let m = url.pathname.match(/^\/api\/repos\/([^/]+)\/([^/]+)\/commits\/HEAD$/)
    if (m) return COLLECTIONS[`${m[1]}/${m[2]}`] ? json(200, { sha: `sha-${m[2]}` }) : json(404, {})
    m = url.pathname.match(/^\/api\/repos\/([^/]+)\/([^/]+)\/git\/trees\/([^/]+)$/)
    if (m) return json(200, { sha: m[3], tree: Object.keys(COLLECTIONS[`${m[1]}/${m[2]}`] ?? {}).map(path => ({ path, type: 'blob' })) })
    if (url.pathname === '/api/search/repositories') {
      const words = (url.searchParams.get('q') ?? '').split(' ').filter(w => w && !w.startsWith('topic:'))
      const items = GITHUB_REPOS.filter(r => words.every(w => `${r.full_name} ${r.description}`.toLowerCase().includes(w.toLowerCase())))
      return json(200, { total_count: items.length, items })
    }
    m = url.pathname.match(/^\/raw\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/)
    if (m) {
      const text = COLLECTIONS[`${m[1]}/${m[2]}`]?.[decodeURIComponent(m[4]!)]
      res.writeHead(text === undefined ? 404 : 200, { 'Content-Type': 'text/plain', Connection: 'close' })
      return res.end(text ?? 'not found')
    }
    if (url.pathname === '/smithery/skills') {
      const q = (url.searchParams.get('q') ?? '').toLowerCase()
      const items = SMITHERY.filter(s => !q || `${s.slug} ${s.description}`.toLowerCase().includes(q))
      return json(200, { skills: items, pagination: { currentPage: 1, pageSize: 20, totalPages: 1, totalCount: items.length } })
    }
    json(404, {})
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  state.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  state.close = () => new Promise<void>(resolve => {
    server.closeAllConnections?.()
    server.close(() => resolve())
  })
  return state
}

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

async function runCommand(window: Page, label: string): Promise<void> {
  await window.keyboard.press(`${MOD}+Shift+P`)
  const input = window.getByTestId('command-palette').getByRole('combobox')
  await expect(input).toBeFocused()
  await window.keyboard.type(label)
  await expect(window.getByTestId('command-palette').getByRole('option').first()).toContainText(label)
  await window.keyboard.press('Enter')
}

function workspaceRoot(configDir: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  return config.workspaces[0]!.rootPath
}

function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

const rows = (window: Page) => window.getByTestId('skills-marketplace-entry')
const row = (window: Page, name: string) => rows(window).filter({ has: window.getByText(name, { exact: true }) })
const tab = (window: Page, name: string) => window.getByRole('radiogroup', { name: 'Marketplace view' }).getByRole('radio', { name })
const shots = process.env.SKL01_SCREENSHOTS

test('Skills Marketplace: Official, Community and Installed tabs, search, paging, badges and the GitHub rate limit', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const catalogs = await startFakeCatalogs()
  try {
    const { window } = await launch({
      env: {
        NEXGILE_GITHUB_API_URL: `${catalogs.url}/api`,
        NEXGILE_GITHUB_RAW_URL: `${catalogs.url}/raw`,
        NEXGILE_SMITHERY_REGISTRY_URL: `${catalogs.url}/smithery`,
      },
    })
    await setUpFakeModel(window, llm)
    // A workspace skill with the same name as the Anthropic "pdf" skill
    write(join(workspaceRoot(profile.configDir), 'skills', 'pdf', 'SKILL.md'), skillMd('pdf', 'Our own PDF helper'))

    // The command palette opens the marketplace; Back goes to the Skills list, whose button opens it again.
    await runCommand(window, 'Browse Skills Marketplace')
    await expect(window.getByRole('heading', { name: 'Skills Marketplace' })).toBeVisible()
    await window.getByRole('button', { name: 'Back to Skills' }).click()
    await window.getByRole('button', { name: 'Browse Marketplace' }).first().click()
    await expect(window.getByRole('heading', { name: 'Skills Marketplace' })).toBeVisible()

    // AC1: Official lists Anthropic and Vercel skills with Official badges.
    await expect(tab(window, 'Official')).toHaveAttribute('aria-checked', 'true')
    // 24 skills, sorted by name: the first 20, then Load more
    await expect(rows(window)).toHaveCount(20)
    await expect(row(window, 'Bulk 00').getByTestId('skills-marketplace-official')).toHaveText('Official')
    await expect(rows(window).and(window.locator('[data-tier="community"]'))).toHaveCount(0)
    await window.getByRole('button', { name: 'Load more' }).click()
    await expect(rows(window)).toHaveCount(24)
    await expect(window.getByRole('button', { name: 'Load more' })).toHaveCount(0)
    const pdf = row(window, 'Pdf')
    await expect(pdf).toBeVisible()
    await expect(pdf.getByTestId('skills-marketplace-official')).toHaveText('Official')
    await expect(pdf.getByTestId('skills-marketplace-source')).toHaveText('by Anthropic · License: Complete terms in LICENSE.txt')
    await expect(pdf.getByTestId('skills-marketplace-installed')).toHaveText('Installed (Workspace)')
    await expect(row(window, 'Frontend Design').getByTestId('skills-marketplace-installed')).toHaveCount(0)
    const react = row(window, 'React Best Practices')
    await expect(react.getByTestId('skills-marketplace-official')).toHaveText('Official')
    await expect(react.getByTestId('skills-marketplace-source')).toHaveText('by vercel · License: MIT')
    await window.getByLabel('Search skills').fill('react')
    await expect(rows(window)).toHaveCount(1)
    await expect(react).toBeVisible()
    if (shots) await window.screenshot({ path: join(shots, 'skl01-official.png') })
    await window.getByRole('button', { name: 'Clear search' }).click()
    await expect(rows(window)).toHaveCount(20)
    if (shots) await window.screenshot({ path: join(shots, 'skl01-official-all.png') })

    // AC2: Community says that community skills are not reviewed; Smithery and GitHub entries,
    // Verified where Smithery says so, and the Anthropic pdf skill only once (under Official).
    await tab(window, 'Community').click()
    await expect(window.getByTestId('skills-marketplace-community-notice')).toHaveText('Community skills are not reviewed by Nexgile.')
    await expect(row(window, 'Release Notes Writer')).toBeVisible()
    await expect(row(window, 'Release Notes Writer').getByTestId('skills-marketplace-verified')).toHaveText('Verified')
    await expect(row(window, 'Release Notes Writer').getByTestId('skills-marketplace-source')).toContainText('by acme · from Smithery')
    await expect(row(window, 'Meeting Notes').getByTestId('skills-marketplace-verified')).toHaveCount(0)
    await expect(row(window, 'Agent Kit').getByTestId('skills-marketplace-collection')).toHaveText('Collection')
    await expect(row(window, 'Agent Kit').getByTestId('skills-marketplace-source')).toContainText('from GitHub')
    await expect(rows(window).and(window.locator('[data-tier="official"]'))).toHaveCount(0)
    await expect(row(window, 'Pdf')).toHaveCount(0)
    await expect(row(window, 'Skills')).toHaveCount(0)
    await expect(window.getByTestId('skills-marketplace-official')).toHaveCount(0)
    if (shots) await window.screenshot({ path: join(shots, 'skl01-community.png') })

    // AC3: with GitHub rate-limited, the list says so and shows the reset time.
    catalogs.githubRateLimited = true
    await tab(window, 'Official').click()
    await window.getByRole('button', { name: 'Refresh', exact: true }).click()
    const expectedTime = await window.evaluate((ms) => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }), RESET_SECONDS * 1000)
    const limit = window.getByTestId('skills-marketplace-rate-limit')
    await expect(limit).toContainText(`GitHub's rate limit was reached. It resets at ${expectedTime}.`)
    await expect(limit).toContainText('Affected: Anthropic, Vercel.')
    await expect(limit).toContainText('Showing the list saved last time.')
    await expect(limit).toContainText('Add a GitHub token below to raise the limit.')
    // The copy saved before the limit is still listed
    await expect(row(window, 'Bulk 00')).toBeVisible()
    if (shots) await window.screenshot({ path: join(shots, 'skl01-rate-limited.png') })
    await tab(window, 'Community').click()
    await expect(row(window, 'Release Notes Writer')).toBeVisible()
    await window.getByRole('button', { name: 'Refresh', exact: true }).click()
    await expect(window.getByTestId('skills-marketplace-rate-limit')).toContainText('Affected: GitHub.')
    await expect(row(window, 'Release Notes Writer')).toBeVisible()
    // SKL-01-16: no reset time in GitHub's answer: "Try again later", never a made-up time
    catalogs.githubRateLimited = 'no_reset'
    await tab(window, 'Official').click()
    await window.getByRole('button', { name: 'Refresh', exact: true }).click()
    await expect(window.getByTestId('skills-marketplace-rate-limit')).toContainText("GitHub's rate limit was reached. Try again later.")
    await expect(window.getByTestId('skills-marketplace-rate-limit')).not.toContainText('It resets at')

    // A GitHub token is saved and sent to GitHub (only).
    catalogs.githubRateLimited = false
    await tab(window, 'Official').click()
    await window.getByLabel('GitHub token', { exact: true }).fill('ghp_e2e_token')
    await window.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(window.getByTestId('skills-marketplace-github-token')).toContainText('A token is saved.')
    await expect(window.getByTestId('skills-marketplace-rate-limit')).toHaveCount(0)
    await expect.poll(() => catalogs.requests.filter(r => r.headers.authorization === 'Bearer ghp_e2e_token').length).toBeGreaterThan(0)
    expect(catalogs.requests.filter(r => r.headers.authorization).every(r => r.path.startsWith('/api/'))).toBe(true)

    // Installed lists the workspace's skills.
    await tab(window, 'Installed (1)').click()
    const installed = window.getByTestId('skills-marketplace-installed-entry')
    await expect(installed).toHaveCount(1)
    await expect(installed.first()).toContainText('pdf')
    await expect(installed.first()).toContainText('Workspace')
    if (shots) await window.screenshot({ path: join(shots, 'skl01-installed.png') })

    // Removing the token
    await tab(window, 'Official').click()
    await window.getByRole('button', { name: 'Remove', exact: true }).click()
    await expect(window.getByTestId('skills-marketplace-github-token')).toContainText('No token saved.')

    // Settings → Skills (SKL-05) links here too: the header button and the footer link
    await window.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: 'Skills', exact: true }).click()
    await window.getByRole('button', { name: 'Skills Marketplace', exact: true }).last().click()
    await expect(window.getByRole('heading', { name: 'Skills Marketplace' })).toBeVisible()
    await window.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: 'Skills', exact: true }).click()
    await window.getByRole('button', { name: 'Browse Marketplace' }).last().click()
    await expect(window.getByRole('heading', { name: 'Skills Marketplace' })).toBeVisible()
  } finally {
    await catalogs.close()
  }
})
