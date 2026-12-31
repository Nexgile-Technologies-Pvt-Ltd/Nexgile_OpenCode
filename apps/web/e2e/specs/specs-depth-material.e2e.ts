/**
 * MSR-1 (#2232): `bun run specs:depth load` in an organisation that has nothing yet, on the local stack:
 *
 * - The shop: its files stand in Knowledge in their folders, its repository is connected and read by the agent, and its
 *   tickets are copied. The words of planted mistakes stand where the answer sheet says (docs/test-scenarios/depth).
 * - Loading again adds nothing. A file that a person changed stays as they left it, and the command says so.
 * - The invoices go into a project of their own, a file that was left out at first comes with the next load.
 */
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import type { Page } from '@playwright/test'
import { REPO_ROOT } from '../support/people.ts'
import { runnerContainers } from '../support/runners.ts'
import { clientOf, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const JOBS_MS = 90_000
const MATERIAL = join(REPO_ROOT, 'docs', 'test-scenarios', 'depth')
const { products } = JSON.parse(readFileSync(join(MATERIAL, 'answers.json'), 'utf8')) as { products: Array<{ mistakes: Array<{ number: number; sources: Array<{ file: string; words: string }> }> }> }
const placesOf = (number: number) => products.flatMap((p) => p.mistakes).find((m) => m.number === number)!.sources

/** The command as a developer runs it. */
async function load(team: SpecsTeam, ...words: string[]): Promise<string> {
  const { stdout } = await promisify(execFile)(process.env.NEXGILE_E2E_BUN ?? 'bun', ['--no-env-file', 'scripts/specs-depth.ts', 'load', ...words, `--org=${team.orgSlug}`, `--as=${team.owner.email}`], { cwd: REPO_ROOT, timeout: 180_000 })
  return stdout
}

/** What the project has, counted through the API. */
async function countsOf(team: SpecsTeam, key: string) {
  const api = clientOf(team)
  const project = (await api.call('specs.projects.list', { params: { orgId: team.orgId } })).items.find((p) => p.key === key)!
  const params = { orgId: team.orgId, projectId: project.id }
  const [files, { folders }, { trackers }, { repositories }] = await Promise.all([
    api.call('specs.knowledge.project.list', { params, query: { limit: 100 } }),
    api.call('specs.knowledge.project.folders.list', { params }),
    api.call('specs.trackers.list', { params }),
    api.call('specs.codeRepositories.get', { params }),
  ])
  return {
    files: files.items.filter((f) => f.status === 'ready').length,
    closed: files.items.filter((f) => f.personalData?.state === 'held').length,
    folders: folders.map((f) => f.name).sort(),
    tickets: trackers.map((t) => t.tickets),
    code: repositories.map((r) => [r.fullName, r.state, r.files]),
  }
}

const knowledge = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/knowledge`
const inTree = (page: Page, name: string) => page.getByRole('treeitem', { name: new RegExp(`^${name.replaceAll('.', '\\.')}`) })

test('the shop comes into an empty organisation with its files, code and tickets; once more adds nothing', async ({ page, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [])
  const said = await load(team, 'shop')
  expect(said).toContain('21 files, 2 folders, 40 tickets')
  const there = await countsOf(team, 'SHOP')
  // the agent reads code in a workspace: a stack without them (NEXGILE_DEV_RUNNERS=provider) has the repository connected, to be read by the first question
  const code = runnerContainers() ? ['ready', 126] : ['not_indexed', null]
  expect(there).toEqual({ files: 21, closed: 0, folders: ['Handbook', 'Interviews'], tickets: [40], code: [[`quillfern-${team.orgSlug}/quillfern-shop`, ...code]] })

  expect(await load(team, 'shop')).toContain('everything was there already')
  expect(await countsOf(team, 'SHOP')).toEqual(there)

  await test.step('a planted mistake stands where the answer sheet says', async () => {
    const place = placesOf(201).find((s) => s.file.includes('handbook/'))!
    const name = basename(place.file)
    await page.goto(knowledge(team, 'SHOP'))
    await inTree(page, 'Handbook').press('ArrowRight')
    await inTree(page, name).click({ timeout: 15_000 })
    await expect(page.locator('main')).toContainText(place.words, { timeout: JOBS_MS })
  })
})

test('the invoices: a meeting comes later, and a file that a person changed is left alone', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const meeting = 'meeting-10-december.vtt'
  expect(await load(team, 'invoice', '--project=PAY', '--name=Bills', `--without=${meeting}`)).toContain(`${team.orgSlug}/PAY: 4 files, 0 folders, 0 tickets`)
  await page.goto(knowledge(team, 'PAY'))
  await expect(inTree(page, 'brief.md')).toBeVisible()
  await expect(inTree(page, meeting)).toHaveCount(0)

  const mine = readFileSync(join(MATERIAL, 'invoice', 'brief.md'), 'utf8').replace('# ', '# My own words: ')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Add files', exact: true }).click()
  await (await chooser).setFiles({ name: 'brief.md', mimeType: 'text/markdown', buffer: Buffer.from(mine) })
  await inTree(page, 'brief.md').click()
  await expect(page.locator('main')).toContainText('My own words: ', { timeout: JOBS_MS })

  const again = await load(team, 'invoice', '--project=PAY')
  expect(again).toContain('left alone: brief.md in Knowledge: it was changed there')
  expect(again).toContain('+ 1 files in Knowledge')
  expect(await countsOf(team, 'PAY')).toMatchObject({ files: 5, closed: 0, folders: [], tickets: [], code: [] })
  await page.goto(knowledge(team, 'PAY'))
  await expect(inTree(page, meeting)).toBeVisible()
  await inTree(page, 'brief.md').click()
  await expect(page.locator('main')).toContainText('My own words: ')
})
