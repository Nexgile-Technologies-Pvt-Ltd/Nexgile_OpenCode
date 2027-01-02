/**
 * Thousands of changed files at once, as after a tool that rewrites them or a folder that somebody forgot to ignore: the source control panel stays quick, says how many
 * there are, and "Discard all changes" takes all of them and not only those that it lists (#2305).
 */
import { spawnSync } from 'node:child_process'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { containerOf } from './support/killed-runner.ts'
import { newChat } from './support/live-view.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { createReadyWorkspace } from './support/workspace.ts'

/** More than the 5,000 that the panel lists. */
const FILES = 6_000
const name = (n: number) => `many/part-${String(n).padStart(4, '0')}.txt`

test('a list of 6,000 changed files opens at once, can be read to its end, and all of them are discarded', async ({ page, org, fakeGithub, scriptedModel }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(240_000)
  const model = await scriptedModel(() => ({ text: 'Hello.' }))
  const { workspace, installed } = await createReadyWorkspace(page, org, { fakeGithub, model }, { files: { 'kept.txt': 'as it was\n' } })
  const inCheckout = (script: string): string => {
    const ran = spawnSync('docker', ['exec', '-u', '10001', containerOf(workspace.id), 'sh', '-c', `cd /data/workspace/${installed.repositories[0]!.fullName} && ${script}`], { encoding: 'utf8', timeout: 60_000 })
    expect(ran.status, ran.stderr.slice(0, 300)).toBe(0)
    return ran.stdout.trim()
  }
  inCheckout(`mkdir many && seq -f 'many/part-%04g.txt' ${FILES} | xargs touch && echo changed > kept.txt`)

  await newChat(page)
  await page.getByRole('button', { name: en('sourceControl.title'), exact: true }).click()
  const panel = page.getByRole('region', { name: en('sourceControl.title') })
  const list = panel.getByRole('list', { name: en('sourceControl.changes'), exact: true })
  const row = (path: string) => list.getByRole('listitem', { name: path, exact: true })
  await expect(row('kept.txt')).toBeVisible({ timeout: 30_000 })
  await expect(panel.getByRole('button', { name: `${en('sourceControl.changes')} 6,001`, exact: true })).toBeVisible()
  await expect(panel.getByText(en('sourceControl.truncated'))).toBeVisible()
  // The page draws the rows that can be seen, and says of each which one of how many it is
  expect(await list.getByRole('listitem').count()).toBeLessThan(200)
  await expect(row('kept.txt')).toHaveAttribute('aria-setsize', '5000')
  await expectNoSeriousViolations(page)

  // To the end of the list and back
  const toEdge = (edge: 'end' | 'start') => list.evaluate((ul, block) => ul.scrollIntoView({ block }), edge)
  await toEdge('end')
  await expect(row(name(4_999))).toBeInViewport()
  await expect(row('kept.txt')).toHaveCount(0)
  expect(await list.getByRole('listitem').count()).toBeLessThan(200)
  await toEdge('start')
  await expect(row('kept.txt')).toBeInViewport()

  await panel.getByRole('button', { name: en('sourceControl.moreActions') }).click()
  await page.getByRole('menuitem', { name: en('sourceControl.discardAll') }).click()
  await page.getByRole('dialog').getByRole('button', { name: en('sourceControl.discard'), exact: true }).click()
  await expect(panel.getByText(en('sourceControl.noChanges'))).toBeVisible({ timeout: 30_000 })
  expect(inCheckout('git status --porcelain --untracked-files=all | wc -l; cat kept.txt; ls many 2>/dev/null | wc -l').split(/\s*\n\s*/)).toEqual(['0', 'as it was', '0'])
})
