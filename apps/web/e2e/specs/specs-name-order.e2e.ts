/**
 * Names with a number stand in one order on every page (#2528): "Step 2" before "Step 10". Before, a list that the service orders put "Step 10" first, and one that the page
 * orders put it last, so the same five things stood in another order on the next page.
 *
 * Each list is read from the page as a person reads it: what is done of the requirements, the files of the
 * knowledge, and the choice of a file in the recommended automations. The list of the features keeps the order that people gave it, so it is not one of them.
 */
import type { Locator } from '@playwright/test'
import { clientOf, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const KEY = 'STEPS'
const IN_ORDER = ['Step 1', 'step 2', 'Step 3', 'STEP 10', 'Step 11']
/** The names of `IN_ORDER` in the order in which they stand in `place`, each once. */
const standing = async (place: Locator): Promise<string[]> => {
  const words = (await place.allInnerTexts()).join('\n')
  return IN_ORDER.map((name) => ({ name, at: words.search(new RegExp(`${name}(?!\\d)`)) })).filter(({ at }) => at >= 0).sort((a, b) => a.at - b.at).map(({ name }) => name)
}

test('the same names stand in the same order on each page', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Steps', key: KEY, visibility: 'organisation' })
  const params = { orgId: team.orgId, projectId: project.id }
  // made in an order that is none
  for (const title of ['STEP 10', 'Step 3', 'Step 1', 'Step 11', 'step 2']) {
    const name = title.toLowerCase().replace(' ', '-')
    await client.call('specs.projectDocs.create', { params, body: { kind: 'feature', name, title } })
    await client.call('specs.knowledge.project.createNote', { params, body: { name: title, markdown: `What ${title} is about` } })
  }
  const { page } = team.owner
  const home = specsPaths.project(team.orgSlug, KEY)

  for (const [path, list] of [
    ['progress/requirements', '[data-stage-page]'],
    ['knowledge', '[data-knowledge-tree], [data-knowledge-list]'],
  ] as const) {
    await openShown(page, team, `${home}/${path}`, page.locator(list).first())
    await expect.poll(() => standing(page.locator(list)), { message: path }).toEqual(IN_ORDER)
  }
  await openShown(page, team, `${home}/automations`, page.locator('[data-recommended-knowledge-file]').first())
  const files = page.locator('[data-recommended-knowledge-file]').first().locator('option')
  await expect.poll(async () => (await files.allTextContents()).filter((name) => /^step/i.test(name))).toEqual(IN_ORDER)
})
