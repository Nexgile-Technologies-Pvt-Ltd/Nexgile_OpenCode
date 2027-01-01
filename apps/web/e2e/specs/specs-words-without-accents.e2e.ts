/**
 * #2512: what somebody types on a keyboard without accents finds the word with one, in the lists that the page looks through by itself: the features of a
 * project and its words. Two words in another order, an apostrophe of Word and a long dash are found too, and a word that is not there leaves the list empty.
 * Every list with its words is in `src/__tests__/words-in-lists.test.ts`; those that the server looks through are in platform-api.
 */
import { addProjectMember, clientOf, createProject, expect, specsPaths, testBefore as test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'

test('a word without its accent finds the features and the words of a project', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const client = clientOf(team)
  const at = { orgId: team.orgId, projectId: project.id }
  for (const [name, title] of [['size', 'Größe der Bestellung'], ['letters', 'Letters of O’Connor'], ['days', 'Returns, 10–20 days'], ['cart', 'Cart']] as const) {
    await client.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name, title } })
  }
  for (const [term, meaning] of [['Réclamation', 'What a customer is not content with.'], ['Søren', 'The robot in the hall.'], ['order', 'What a customer buys.']] as const) {
    await client.call('specs.terms.create', { params: at, body: { term, meaning, allowed: [], avoid: [], exceptions: [], codeName: null } })
  }
  const page = team.people[EDITOR]!.page

  await page.goto(`${specsPaths.project(team.orgSlug, 'SHP')}/features`)
  const features = page.locator('[data-features-list] [data-feature-row]')
  await expect(features).toHaveCount(4)
  for (const [typed, found] of [['grosse', 'size'], ['BESTELLUNG GROSSE', 'size'], ['oconnor', 'letters'], ['10-20', 'days']] as const) {
    await page.locator('[data-feature-filter]').fill(typed)
    await expect(features).toHaveCount(1)
    await expect(features).toHaveAttribute('data-feature-row', found)
  }
  await page.locator('[data-feature-filter]').fill('grüße')
  await expect(features).toHaveCount(0)

  await page.goto(`${specsPaths.project(team.orgSlug, 'SHP')}/settings/terms`)
  const terms = page.locator('[data-term-row]')
  await expect(terms).toHaveCount(3)
  for (const [typed, found] of [['reclamation', 'Réclamation'], ['soren', 'Søren'], ['content customer', 'Réclamation']] as const) {
    await page.locator('[data-terms-query]').fill(typed)
    await expect(terms).toHaveCount(1)
    await expect(terms).toHaveAttribute('data-term-row', found)
  }
})
