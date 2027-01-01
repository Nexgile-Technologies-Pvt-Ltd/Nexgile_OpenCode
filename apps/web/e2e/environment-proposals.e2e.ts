/**
 * "Write it for me" on the page of environments (MCH-4, docs/cloud/environments.md#write-it-for-me) in the browser.
 *
 * With runner containers (`NEXGILE_DEV_RUNNERS=provider`; skips without them): the stack's made-up model describes a repository, its first try fails
 * because it overlooked a step, the second one works, a person merges the pull request, and the environment is there with its first build. On any stack,
 * with the platform's answers put in: every state and failure, what each button asks for, the refusals, who does not see any of it, and axe.
 */
import type { Page, Route } from '@playwright/test'
import type { EnvironmentProposalView } from '@nexgile/platform-client'
import { A, B, build, details, environment, proposal } from '../src/settings/__tests__/environments-fixtures'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { asOwner, shareModel } from './support/workspace.ts'

const FLAG = 'cloud.environments'
const environmentsPage = (org: TestOrg, query = '') => `/o/${org.slug}/settings/environments${query}`
const e = (key: string, values?: Record<string, string | number>) => en(`web.settings.environments.${key}`, values)
const w = (key: string, values?: Record<string, string | number>) => e(`write.${key}`, values)
const one = (page: Page, id?: string) => page.locator(id ? `[data-proposal="${id}"]` : '[data-proposal]')
const picture = async (page: Page, name: string, fullPage = false) => {
  if (process.env.NEXGILE_E2E_PICTURES) await page.screenshot({ path: `${process.env.NEXGILE_E2E_PICTURES}/${name}.png`, fullPage })
}

/** Its test asks for a file that has to be made first. With `make` alone, so that nothing has to come from the internet. */
const PROJECT = {
  '.gitignore': 'shop\nprices.txt\n',
  Makefile: `shop: shop.c
\t$(CC) -Wall -o $@ shop.c

prices:
\tprintf 'lamp 20\\n' > prices.txt

test: shop
\ttest -f prices.txt || { echo 'prices.txt is not there. Run "make prices" first.' >&2; exit 1; }
\t./shop lamp < prices.txt | grep -q 20
`,
  'shop.c': `#include <stdio.h>
#include <string.h>

int main(int argc, char **argv) {
    char name[64];
    int price;
    while (scanf("%63s %d", name, &price) == 2)
        if (argc > 1 && strcmp(name, argv[1]) == 0) printf("%d\\n", price);
    return 0;
}
`,
}

test.describe('with runner containers', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(600_000)

  test('an agent describes a repository, repairs its own mistake, and the environment comes with the merge', async ({ page, org, fakeGithub }) => {
    const { repositories: [shop] } = await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
    await fakeGithub.pushCommit(shop!.fullName, PROJECT, 'The shop', { replace: true })
    await shareModel(org, { baseUrl: stack.fakeLlmForRunner, model: 'made-up' })
    await setFlag(FLAG, '--allow-org', org.slug)
    try {
      await page.goto(environmentsPage(org))
      await page.getByRole('button', { name: w('button') }).click()
      const dialog = page.locator('dialog[data-settings-dialog="write-environment"]')
      await dialog.locator(`[data-repository="${shop!.fullName}"]`).click()
      await expectNoSeriousViolations(page)
      await dialog.getByRole('button', { name: w('start') }).click()
      await expect(dialog).toHaveCount(0)
      await expect(one(page)).toHaveAttribute('data-proposal-state', /writing|building/)
      await expect(one(page).locator('[data-try="1"][data-try-result="building"]')).toBeVisible({ timeout: 60_000 })
      await picture(page, 'write-building')

      await expect(one(page).locator('[data-try="1"][data-try-result="failed"]')).toBeVisible({ timeout: 240_000 })
      await one(page).locator('[data-try="1"] [data-try-log]').click()
      await expect(one(page).getByRole('log')).toContainText('Run "make prices" first.')
      await expect(one(page)).toHaveAttribute('data-proposal-state', 'proposed', { timeout: 240_000 })
      await expect(one(page).locator('[data-try="2"][data-try-result="good"]')).toContainText('make prices')
      await expect(one(page).locator('[data-proposal-text]')).toContainText('- "make prices"')
      await expectNoSeriousViolations(page)
      await picture(page, 'write-proposed', true)

      // It is what the pull request holds, and nothing else; the page said nothing of an environment yet
      const [pull] = await fakeGithub.pullRequests(shop!.fullName)
      await expect(one(page).locator('[data-proposal-pull-request]')).toHaveAttribute('data-proposal-pull-request', String(pull!.number))
      expect((await fakeGithub.pullRequestFiles(shop!.fullName, pull!.number)).map(file => file.filename)).toEqual(['.nexgile/environment.yaml'])
      expect(pull!.body).toContain('make prices')
      expect((await asOwner(org, client => client.call('environments.list', { params: { orgId: org.id } }))).items).toEqual([])

      await fakeGithub.mergePullRequest(shop!.fullName, pull!.number)
      await expect(one(page).locator('[data-proposal-said]')).toHaveText(w('now.added'), { timeout: 60_000 })
      await one(page).getByRole('button', { name: w('showEnvironment') }).click()
      await expect(page.locator('[data-build="1"][data-build-state="good"]')).toBeVisible({ timeout: 240_000 })
      await expect(page.locator('[data-build-file=".nexgile/environment.yaml"]')).toContainText('make prices')
    } finally {
      await setFlag(FLAG, '--remove-allow-org', org.slug)
    }
  })
})

interface Answers {
  items: EnvironmentProposalView[]
  hasModel?: boolean
}
/** The platform's answers for the proposals, put in; it gives back what would change something. */
async function answerWith(page: Page, org: TestOrg, answers: Answers, change: (route: Route, path: string) => Promise<void> = route => route.abort()): Promise<string[]> {
  const asked: string[] = []
  const root = `/api/v1/orgs/${org.id}/environment-proposals`
  await page.route(url => url.pathname.startsWith(root), async (route) => {
    const path = new URL(route.request().url()).pathname.slice(root.length)
    if (route.request().method() === 'GET') return route.fulfill({ json: { items: answers.items, hasModel: answers.hasModel ?? true } })
    asked.push(`${route.request().method()} ${path} ${route.request().postData() ?? ''}`.trim())
    return change(route, path)
  })
  const environments = `/api/v1/orgs/${org.id}/environments`
  await page.route(url => url.pathname.startsWith(environments), async (route) => {
    const path = new URL(route.request().url()).pathname.slice(environments.length)
    if (path === '') return route.fulfill({ json: { items: [], mayManage: true, supported: true } })
    if (path.endsWith('/log')) return route.fulfill({ json: { lines: [{ seq: 1, step: 0, at: '2026-12-31T01:01:00.000Z', text: 'added 3 packages' }], after: 1, more: false, ended: true } })
    return route.fulfill({ json: { build: build({ number: 1, state: 'failed', failure: 'check_failed', usable: false }), details: details({ failedStep: 1 }) } })
  })
  return asked
}
const refuse = (route: Route, reason: string, more: object = {}) => route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'English for a log', requestId: 'r', details: { reason, ...more } } } })
const id = (n: number) => `0198a000-0000-7000-8000-${String(n).padStart(12, '0')}`

test.describe('with the answers put in', () => {
  test.beforeEach(async ({ org }) => setFlag(FLAG, '--allow-org', org.slug))
  test.afterEach(async ({ org }) => setFlag(FLAG, '--remove-allow-org', org.slug))

  test('what it tried and what came of it, in both themes, on a computer and on a phone', async ({ page, org }) => {
    const long = `acme/${'Büro-Öffnungszeiten-🏢-<b>-מחירים-'.repeat(6)}`.slice(0, 200)
    await answerWith(page, org, { items: [
      proposal({ id: id(1), state: 'building', pullRequest: null, endedAt: null, tries: [{ ...proposal().tries[0]!, result: 'building', failure: null, message: null, seconds: null }], build: build({ state: 'building', phase: 'steps', progress: { step: 1, of: 2 }, usable: false, endedAt: null }) }),
      proposal({ id: id(2) }),
      proposal({ id: id(3), state: 'failed', failure: 'hosts', message: null, hosts: ['go.dev', 'dl.google.com'], pullRequest: null, tries: [], folder: 'services/stock' }),
      proposal({ id: id(4), state: 'proposed', pullRequest: { number: 5, url: 'https://github.example/pull/5', state: 'merged' }, addedId: B, repository: { id: B, fullName: long, removed: false } }),
    ] })
    await page.goto(environmentsPage(org))
    // The one that is worked on stands open
    await expect(one(page, id(1)).locator('[data-proposal-said]')).toHaveText(`${w('now.building', { number: 1 })} ${e('state.step', { step: 1, of: 2 })}`)
    await expect(one(page, id(2)).locator('[data-try]')).toHaveCount(0)

    await one(page, id(2)).getByRole('button', { expanded: false }).click()
    expect(new URL(page.url()).searchParams.get('proposal')).toBe(id(2))
    await expect(one(page, id(1)).locator('[data-try]')).toHaveCount(0)
    await expect(one(page, id(2)).locator('[data-try="1"]')).toContainText(e('failure.check_failed'))
    await expect(one(page, id(2)).locator('[data-try="2"]')).toContainText('it runs before it now')
    await expect(one(page, id(2)).locator('[data-proposal-pull-request]')).toHaveAttribute('href', 'https://github.example/acme/shop-demo/pull/7')
    await expect(one(page, id(2))).toContainText('$0.01')
    await one(page, id(2)).getByRole('button', { name: w('try.logShow', { number: 1 }) }).click()
    await expect(one(page, id(2)).getByRole('log')).toContainText('added 3 packages')
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
      await picture(page, `write-${colorScheme}`, true)
    }

    // The same after a reload, and by the link of a message
    await page.goto(environmentsPage(org, `?proposal=${id(3)}`))
    await expect(one(page, id(3)).locator('[data-proposal-failure="hosts"]')).toBeVisible()
    await expect(one(page, id(3)).locator('[data-proposal-hosts] li')).toHaveText(['go.dev', 'dl.google.com'])
    await expect(one(page, id(3)).getByRole('link', { name: w('openNetwork') })).toHaveAttribute('href', `/o/${org.slug}/settings/network`)
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `nothing is wider than ${width}`).toBe(true)
    }
    await expect(one(page, id(4))).toContainText('<b>')
    await expectNoSeriousViolations(page)
    await picture(page, 'write-phone', true)
    await page.goto(environmentsPage(org, `?proposal=${id(9)}`))
    await expect(page.getByText(w('gone'))).toBeVisible()
  })

  test('Stop, Try again, Delete and the window ask for what they say, once, and say why they are refused', async ({ page, org, fakeGithub, consoleGuard }) => {
    consoleGuard.allow(/status of 409/)
    const { repositories: [shop] } = await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
    const active = proposal({ id: id(1), state: 'writing', pullRequest: null, endedAt: null, tries: [] })
    const answers: Answers = { items: [active] }
    let refusal: { reason: string; more?: object } | null = null
    const asked = await answerWith(page, org, answers, async (route, path) => {
      if (refusal) return refuse(route, refusal.reason, refusal.more)
      if (path.endsWith('/stop')) return route.fulfill({ json: { proposal: (answers.items = [{ ...active, stopping: true }])[0] } })
      if (route.request().method() === 'DELETE') { answers.items = []; return route.fulfill({ status: 204 }) }
      const begun = proposal({ id: id(2), state: 'writing', pullRequest: null, endedAt: null, tries: [], folder: 'apps/shop' })
      answers.items = [begun, ...answers.items]
      return route.fulfill({ status: 201, json: { proposal: begun } })
    })
    await page.goto(environmentsPage(org))

    refusal = { reason: 'over' }
    await one(page).getByRole('button', { name: e('stop'), exact: true }).click()
    await expect(one(page).getByText(w('problem.over'))).toBeVisible()
    refusal = null
    await one(page).getByRole('button', { name: e('stop'), exact: true }).dblclick()
    await expect(one(page).getByRole('button', { name: e('stopping') })).toBeDisabled()
    expect(asked.filter(line => line.includes('/stop'))).toHaveLength(2)
    // The keyboard stays at the proposal, not at the top of the page
    await expect(one(page).getByRole('button', { expanded: true })).toBeFocused()

    answers.items = [proposal({ id: id(1), state: 'failed', failure: 'tries', pullRequest: null, folder: 'apps/shop', resourceClass: 'large', repository: { id: shop!.id, fullName: shop!.fullName, removed: false } })]
    await expect(one(page).locator('[data-proposal-failure="tries"]')).toBeVisible()
    await one(page).getByRole('button', { name: w('again') }).click()
    const dialog = page.locator('dialog[data-settings-dialog="write-environment"]')
    await expect(dialog.getByLabel(e('folder'))).toHaveValue('apps/shop')
    await expect(dialog).toContainText(shop!.fullName)
    await dialog.getByLabel(e('folder')).fill('../secrets')
    await expect(dialog.getByRole('button', { name: w('start') })).toBeDisabled()
    await dialog.getByLabel(e('folder')).fill('apps/shop')
    refusal = { reason: 'already_writing', more: { proposalId: id(1) } }
    await dialog.getByRole('button', { name: w('start') }).click()
    await expect(dialog.getByText(w('problem.alreadyWriting'))).toBeVisible()
    await expect(dialog.getByRole('button', { name: e('showThere') })).toBeVisible()
    refusal = { reason: 'too_many', more: { max: 3 } }
    await dialog.getByRole('button', { name: w('start') }).click()
    await expect(dialog.getByText(w('problem.tooMany_other', { count: 3 }))).toBeVisible()
    refusal = null
    await dialog.getByLabel(e('folder')).press('Enter')
    await expect(dialog).toHaveCount(0)
    expect(JSON.parse(asked.at(-1)!.slice('POST '.length))).toMatchObject({ repositoryId: shop!.id, folder: 'apps/shop', resourceClass: 'large' })
    await expect(one(page, id(2)).locator('[data-proposal-said]')).toHaveText(w('now.writing'))

    await one(page, id(1)).getByRole('button', { expanded: false }).click()
    await one(page, id(1)).locator('[data-proposal-delete]').click()
    await page.getByRole('dialog').getByRole('button', { name: e('delete'), exact: true }).click()
    await expect(one(page)).toHaveCount(0)
    expect(asked.at(-1)).toBe(`DELETE /${id(1)}`)
  })

  test('without a model the window says what is missing; fifty of them are five and a button', async ({ page, org }) => {
    const answers: Answers = { items: [], hasModel: false }
    await answerWith(page, org, answers)
    await page.goto(environmentsPage(org))
    await page.getByRole('button', { name: w('button') }).click()
    const dialog = page.locator('dialog[data-settings-dialog="write-environment"]')
    await expect(dialog.getByText(w('failure.noModel'))).toBeVisible()
    await expect(dialog.getByRole('link', { name: w('openAi') })).toHaveAttribute('href', `/o/${org.slug}/settings/ai`)
    await expect(dialog.getByRole('button', { name: w('start') })).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: w('button') })).toBeFocused()

    answers.items = Array.from({ length: 50 }, (_, n) => proposal({ id: id(n + 1) }))
    await page.reload()
    await expect(one(page)).toHaveCount(5)
    await page.getByRole('button', { name: w('showAll', { number: 50 }) }).click()
    await expect(one(page)).toHaveCount(50)
  })

  test('an environment without a file offers it for its own repository', async ({ page, org }) => {
    await answerWith(page, org, { items: [] })
    const shop = environment({ id: A, folder: 'apps/shop', resourceClass: 'small' })
    const root = `/api/v1/orgs/${org.id}/environments`
    const reading = { name: null, files: [], notes: [], problems: [], packages: [], features: [], variables: [], secrets: [], ports: [] }
    await page.route(url => url.pathname.startsWith(root), route => route.fulfill({ json: new URL(route.request().url()).pathname === root ? { items: [shop], mayManage: true, supported: true } : new URL(route.request().url()).pathname.endsWith('/builds') ? { items: [build()], nextCursor: null } : { build: build(), details: details({ steps: [], reading }) } }))
    await page.goto(environmentsPage(org))
    await page.locator('[data-build-no-file]').getByRole('button', { name: w('button') }).click()
    const dialog = page.locator('dialog[data-settings-dialog="write-environment"]')
    await expect(dialog).toContainText('acme/shop-demo')
    await expect(dialog.getByLabel(e('folder'))).toHaveValue('apps/shop')
    await expect(dialog.getByRole('button', { name: w('start') })).toBeEnabled()
  })
})

test('it is not offered to an editor, nor where no AI is used, and the platform refuses both', async ({ page, org, addMember, signInAs, fakeGithub, consoleGuard }) => {
  consoleGuard.allow(/status of 40[39]/)
  const { repositories: [shop] } = await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
  await setFlag(FLAG, '--allow-org', org.slug)
  try {
    await asOwner(org, client => client.call('ai.use.put', { params: { orgId: org.id }, body: { usesAi: false } }))
    await page.goto(environmentsPage(org))
    await expect(page.getByRole('button', { name: e('add') })).toBeVisible()
    await expect(page.getByRole('button', { name: w('button') })).toHaveCount(0)
    const refused = await asOwner(org, client => client.call('environments.proposals.create', { params: { orgId: org.id }, body: { repositoryId: shop!.id } }).catch((error: unknown) => error))
    expect(refused).toMatchObject({ status: 409 })

    await addMember(org, 'editor@acme.test', 'editor')
    await signInAs(page, 'editor@acme.test', environmentsPage(org))
    await expect(page.getByText(e('emptyAsk'))).toBeVisible()
    await expect(page.getByRole('button', { name: w('button') })).toHaveCount(0)
    expect(await platformClient(page.request).call('environments.proposals.list', { params: { orgId: org.id } }).catch((error: unknown) => error)).toMatchObject({ status: 403 })
  } finally {
    await setFlag(FLAG, '--remove-allow-org', org.slug)
  }
})
