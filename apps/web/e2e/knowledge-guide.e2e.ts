/** Each page about wiki, code, data and look back opens the guide for administrators at its part (#2301); with the switches off no page does. */
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { en } from './support/session-checks.ts'
import { connectShop } from './support/wikis.ts'

const FLAGS = ['cloud.repository_wiki', 'cloud.platform_code_index', 'cloud.data_agent', 'cloud.look_back']
const PARTS = [
  { part: 'wiki', path: '/agents/wiki', heading: 'The wiki of a repository' },
  { part: 'code', path: '/settings/git', heading: 'Questions about code without a workspace' },
  { part: 'databases', path: '/settings/databases', heading: 'Databases that a chat can ask' },
  { part: 'answers', path: '/agents/data', heading: 'Answers about data, and kept pages' },
  { part: 'lookBack', path: '/settings/ai', heading: 'Looking back at a chat' },
]

test.beforeEach(async ({ org }) => {
  test.skip(!!STAGING_DIR(), 'it changes switches, which the staging run may not')
  for (const flag of FLAGS) await setFlag(flag, '--enabled', 'true', '--allow-org', org.slug)
})
test.afterEach(async ({ org }) => {
  for (const flag of FLAGS) await setFlag(flag, '--remove-allow-org', org.slug)
})

test('an Owner finds from each page what it does, what it costs and who sees what', async ({ page, org, fakeGithub }) => {
  await connectShop(page.request, org, fakeGithub)
  await signInAs(page, org.owner.email, '/unsubscribe')
  for (const { part, path, heading } of PARTS) {
    await page.goto(`/o/${org.slug}${path}`)
    const link = page.locator(`[data-knowledge-guide="${part}"]`).getByText(en('web.knowledge.guide'), { exact: true })
    await link.scrollIntoViewIfNeeded()
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/guide-${part}.png` })
    const opened = page.context().waitForEvent('page')
    await link.click()
    const guide = await opened
    await expect(guide.getByRole('heading', { name: heading, exact: true })).toBeInViewport()
    if (process.env.SHOTS) await guide.screenshot({ path: `${process.env.SHOTS}/guide-${part}-opened.png` })
    if (part === 'wiki') await expectNoSeriousViolations(guide)
    await guide.close()
  }
})
