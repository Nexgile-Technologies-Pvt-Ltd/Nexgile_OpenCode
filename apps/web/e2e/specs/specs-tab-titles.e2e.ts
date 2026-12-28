/**
 * The title of the tab on the pages of Specs, on the local stack: what is open, then the project, so that several tabs and the browser's
 * history can be told apart. The organisation and the product follow (`shell/titles.ts`).
 */
import { en } from '../support/session-checks.ts'
import { clientOf, createProject, expect, HAS_NEW_SCREENS, setNewScreens, specsPaths, test } from './support/specs-fixtures.ts'

test('a list, a work item and a page outside of a project each name themselves in the tab', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Fahrgastrechte 車', key: 'FGR' })
  const item = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Pay half of the price <b>' } })
  // the names of the tabs; the names in the side menu are the test below
  if (HAS_NEW_SCREENS) await setNewScreens(team, false)
  const { page } = team.owner
  const titled = (...parts: string[]) => expect(page).toHaveTitle([...parts, team.org.name, en('web.shell.productName')].join(' · '))
  const list = specsPaths.project(team.orgSlug, project.key)

  await page.goto(list)
  await titled(en('specs.project.tabs.specs'), project.name)
  await page.goto(`${list}/items`)
  await titled(en('specs.project.tabs.items'), project.name)
  await page.goto(specsPaths.item(team.orgSlug, project.key, item.key))
  await titled(`${item.key} Pay half of the price <b>`, project.name)
  await page.goBack()
  await titled(en('specs.project.tabs.items'), project.name)
  await page.goto(`${specsPaths.home(team.orgSlug)}/my-work`)
  await titled(en('specs.views.myWork.title'))
  await page.goto(specsPaths.home(team.orgSlug))
  await titled(en('web.titles.specs'))
})

test('on the new screens each page names itself as the side menu does', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Fahrgastrechte 車', key: 'FGR' })
  await setNewScreens(team, true)
  const { page } = team.owner
  const list = specsPaths.project(team.orgSlug, project.key)
  for (const [path, name] of [
    ['', 'specs.menu.place.home'], ['/requirements', 'specs.menu.place.requirements'], ['/design', 'specs.menu.place.designs'], ['/items', 'specs.menu.place.work'], ['/tests', 'specs.project.tabs.tests'],
    ['/tools', 'specs.menu.place.tools'], ['/demands', 'specs.menu.tool.demands'], ['/history', 'specs.menu.tool.history'], ['/settings/general', 'specs.project.tabs.settings'],
  ] as const) {
    await page.goto(`${list}${path}`)
    await expect(page, path).toHaveTitle([en(name), project.name, team.org.name, en('web.shell.productName')].join(' · '))
  }
})
