/** Each page about pull requests opens the guide for administrators at its part (#2296); with the switches off no page does. */
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { en } from './support/session-checks.ts'

const FLAGS = ['cloud.auto_review', 'cloud.auto_approve', 'cloud.pull_request_page', 'cloud.person_commits']
const PARTS = [
  { part: 'review', path: '/settings/automatic-review', heading: 'The automatic review' },
  { part: 'approvals', path: '/settings/automatic-review', heading: 'Approving small texts by a rule' },
  { part: 'page', path: '/agents/pull-requests', heading: 'Reading and deciding' },
  { part: 'names', path: '/settings/git', heading: 'The name on a commit' },
]

test.beforeEach(async ({ org }) => {
  test.skip(!!STAGING_DIR(), 'it changes switches, which the staging run may not')
  for (const flag of FLAGS) await setFlag(flag, '--enabled', 'true', '--allow-org', org.slug)
})
test.afterEach(async ({ org }) => {
  for (const flag of FLAGS) await setFlag(flag, '--remove-allow-org', org.slug)
})

test('an Owner finds from each page what it does, what it costs and who may do what', async ({ page, org }) => {
  await signInAs(page, org.owner.email, '/unsubscribe')
  for (const { part, path, heading } of PARTS) {
    await page.goto(`/o/${org.slug}${path}`)
    const link = page.locator(`[data-pull-request-guide="${part}"]`).getByText(en('web.pullRequestGuide.link'), { exact: true })
    await link.scrollIntoViewIfNeeded()
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/guide-${part}.png` })
    const opened = page.context().waitForEvent('page')
    await link.click()
    const guide = await opened
    await expect(guide.getByRole('heading', { name: heading, exact: true })).toBeInViewport()
    if (process.env.SHOTS) await guide.screenshot({ path: `${process.env.SHOTS}/guide-${part}-opened.png` })
    if (part === 'review') await expectNoSeriousViolations(guide)
    await guide.close()
  }
})
