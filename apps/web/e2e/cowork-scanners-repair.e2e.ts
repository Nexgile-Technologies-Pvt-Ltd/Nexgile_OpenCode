/**
 * The whole way of a repair in groups (SCN-3, docs/cloud/other-scanners.md) on the local stack, with a real workspace container, the fake GitHub, the made-up
 * Snyk and a scripted model: two packages of a repository, one with a small step and one with a large one, so two pull requests, one open at a time.
 *
 * - The first keeps the tests green. It names the entries that it closes, although the agent does not. After its merge the scanner shows them closed, and so do we.
 * - The second breaks a test that the agent cannot repair: it stays a draft, says so, and is not offered as finished.
 */
import { autoModeVerdict, isAutoModeReview, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { setFindings } from './support/code-findings.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { connectSnyk, LODASH, readAgain, snykFor, there } from './support/scanners.ts'
import { landingPush, SHOW_BRANCH, threadBranchIn } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces, shareModel } from './support/workspace.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setFlag('cloud.start_outside', '--allow-org', org.slug)
  await setFindings(page.request, org, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setFindings(page.request, org, false)
  await setFlag('cloud.start_outside', '--remove-allow-org', org.slug)
  await deleteWorkspaces(org)
})

const words = (key: string, values?: Record<string, string | number>) => en(`web.security.${key}`, values)
const FASTIFY = { key: 'SNYK-JS-FASTIFY-3136527', title: 'Content-Type is not checked', severity: 'medium', cwe: [352], problems: ['CVE-2022-41919'], dependency: { name: 'fastify', version: '3.29.0', fixedIn: '4.10.2' } }
const PACKAGE = (lodash: string, fastify: string) => `${JSON.stringify({ name: 'shop', version: '1.0.0', dependencies: { lodash, fastify }, scripts: { test: 'node test.js' } }, null, 2)}\n`
/** A shop that works with any lodash, and with no fastify after the third. */
const TEST = "const { dependencies } = require('./package.json')\nif (!dependencies.lodash.startsWith('4.')) throw new Error('lodash is another one')\nif (!dependencies.fastify.startsWith('3.')) { console.error('not ok: the routes need fastify 3'); process.exit(1) }\nconsole.log('ok')\n"

test('@slow two packages are raised: one is merged and closed at the scanner, one breaks the tests and says so', async ({ page, org, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(600_000)
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow('https://host.docker.internal:4112')
  const tasks: string[] = []
  const tested: string[] = []
  const scripted = await scriptedModel((body): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const report = offeredToolName(body, /report_to_project$/)
    if (!report) return offeredToolName(body, /start_thread$/) ? { content: 'NO_REPLY' } : undefined
    const results = toolResultTexts(body)
    const [edit, bash] = [offeredToolName(body, /(^|_)edit$/)!, offeredToolName(body, /(^|_)bash$/)!]
    const run = (command: string): FakeTurn => ({ toolCalls: [{ name: bash, arguments: { command } }] })
    if (results.length === 0) tasks.push(lastUserText(body))
    const isSmall = JSON.stringify(body).includes('4.17.21')
    const [name, from, to] = isSmall ? ['lodash', '4.17.15', '4.17.21'] : ['fastify', '3.29.0', '4.10.2']
    switch (results.length) {
      case 0: return { toolCalls: [{ name: edit, arguments: { path: 'package.json', edits: [{ oldText: `"${name}": "${from}"`, newText: `"${name}": "${to}"` }] } }] }
      case 1: return run('bun run test 2>&1; echo "tests ended with $?"')
      case 2: tested.push(results[1]!); return run(`git add -A && git commit -m "Raise ${name} to ${to}" && ${SHOW_BRANCH}`)
      case 3: return run(landingPush(body))
      case 4: return run(isSmall
        ? `printf 'Raises lodash from 4.17.15 to 4.17.21. The tests pass.\\n' | gh pr create --base main --head ${threadBranchIn(results)} --title 'Raise lodash' --body-file -`
        : `printf 'The tests fail: the routes need fastify 3.\\n' | gh pr create --draft --base main --head ${threadBranchIn(results)} --title 'Raise fastify' --body-file -`)
      case 5: return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: isSmall ? 'lodash is raised.' : 'fastify is raised, and the tests fail: the routes need fastify 3.', did: 'Changed package.json.' } }] }
      default: return { content: 'Reported.' }
    }
  }, { reply: 'Ready.' })
  await shareModel(org, scripted)
  const { installed } = await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard }, { files: { 'package.json': PACKAGE('4.17.15', '3.29.0'), 'test.js': TEST } })
  const repository = installed.repositories[0]!
  const client = platformClient(page.request)
  const { htmlUrl } = (await client.call('repositories.list', { params: { orgId: org.id }, query: { limit: 100 } })).items.find(({ id }) => id === repository.id)! as { htmlUrl?: string }
  const snyk = await snykFor([{ repository: htmlUrl ?? `https://github.com/${repository.fullName}`, entries: [LODASH, { ...LODASH, key: 'SNYK-JS-LODASH-590103', title: 'Prototype Pollution', problems: ['CVE-2020-8203'] }, FASTIFY] }])
  const { id: sourceId } = await connectSnyk(page.request, org, snyk)
  const settings = await client.call('security.settings.get', { params: { orgId: org.id } })
  await client.call('security.settings.set', { params: { orgId: org.id }, body: { acceptNeedsAdmin: settings.acceptNeedsAdmin, tellFrom: settings.tellFrom, version: settings.version, repairsAtOnce: 1 } })

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/o/${org.slug}/agents/security`)
  await expect(page.locator('[data-security-page][data-ready]')).toBeVisible()
  await page.locator('[data-group="packages"] [data-group-start]').click()
  await expect(page.locator('[data-group-chosen="2"]')).toBeVisible()
  await page.getByRole('dialog').locator('[data-save]').click()
  const piece = (n: number) => page.locator(`[data-piece="${n}"]`)
  await expect(piece(1)).toHaveAttribute('data-piece-state', /^(working|ready)$/, { timeout: 60_000 })
  await expect(piece(2)).toHaveAttribute('data-piece-state', 'waiting')
  await expect(piece(1)).toHaveAttribute('data-piece-state', 'ready', { timeout: 180_000 })
  // nobody hears the wish of a scanner as an order: what it wrote came along as text
  expect(tasks[0]!.slice(0, tasks[0]!.indexOf('<outside_context'))).not.toContain('Command Injection')
  expect(tasks[0]).toContain('4.17.21')
  expect(tested[0]).toContain('tests ended with 0')

  // the platform names the entries, with their links
  const pulls = () => fakeGithub.pullRequests(repository.fullName)
  await expect.poll(async () => (await pulls()).find(({ title }) => title === 'Raise lodash')?.body ?? '', { timeout: 60_000 }).toContain('Closes these entries of other scanners:')
  const [lodash] = (await pulls()).filter(({ title }) => title === 'Raise lodash')
  expect(lodash!.body).toMatch(/^Raises lodash from 4\.17\.15 to 4\.17\.21\./)
  for (const key of ['SNYK-JS-LODASH-1040724', 'SNYK-JS-LODASH-590103']) expect(lodash!.body).toContain(key)
  expect(lodash!.body).not.toContain('FASTIFY')
  await expect(page.locator('[data-batch-progress]')).toContainText(words('batch.held.open'))
  await expectNoSeriousViolations(page)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/groups-ready.png` })

  // a person merges it, the scanner looks again, and the next pull request begins
  await fakeGithub.mergePullRequest(repository.fullName, lodash!.number)
  await expect(piece(1)).toHaveAttribute('data-piece-state', 'merged', { timeout: 60_000 })
  await expect(piece(2)).toHaveAttribute('data-piece-state', 'tests_fail', { timeout: 180_000 })
  expect(tested[1]).toContain('tests ended with 1')
  await expect(piece(2)).toContainText(words('batch.piece.testsFail'))
  await expect(piece(2)).not.toContainText(words('batch.piece.ready'))
  const entries = snyk.entries[0]!
  for (const id of entries.slice(0, 2)) await there(id, { status: 'resolved' })
  await readAgain(page.request, org, sourceId)
  const all = (await client.call('security.findings.list', { params: { orgId: org.id }, query: { state: 'all', limit: 100 } })).items
  expect(all.map(({ dependency, state }) => [dependency?.name, state]).sort()).toEqual([['fastify', 'in_repair'], ['lodash', 'repaired'], ['lodash', 'repaired']])
  const one = await client.call('security.findings.get', { params: { orgId: org.id, findingId: all.find(({ dependency }) => dependency?.name === 'lodash')!.id } })
  expect(one.entries.map(({ source, state }) => [source, state])).toEqual([['Snyk', 'fixed']])
  await page.reload()
  await expect(piece(2)).toBeVisible()
  if (process.env.SHOTS) await page.locator('[data-repair-groups]').screenshot({ path: `${process.env.SHOTS}/groups-merged.png` })
})
