import { existsSync, writeFileSync } from 'node:fs'
import { addProjectMember, setNewScreens, test } from './support/specs-fixtures.ts'
test('play', async ({ bigProject }) => {
  test.setTimeout(0)
  const shop = await bigProject()
  const cookies = async (who: typeof shop.team.owner) => ({ cookies: (await who.page.context().storageState()).cookies, origins: [] })
  await setNewScreens(shop.team, true)
  writeFileSync('/tmp/play/shop.json', JSON.stringify({ orgId: shop.team.orgId, orgSlug: shop.team.orgSlug, project: shop.project.key, projectId: shop.project.id, specs: shop.specs.map(s => ({ id: s.id, slug: s.slug })), documents: shop.documents, owner: await cookies(shop.team.owner), editor: await cookies(shop.editor), people: Object.fromEntries(await Promise.all(Object.entries(shop.team.people).map(async ([k, v]) => [k, await cookies(v)]))) }))
  while (!existsSync('/tmp/play/stop')) await new Promise(r => setTimeout(r, 1000))
})
