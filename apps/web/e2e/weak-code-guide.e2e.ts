/** Each page about findings, searches, scanners, packages, attack tests and public code opens the guide for administrators at its part (#2300). */
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { en } from './support/session-checks.ts'

const FLAGS = ['cloud.findings', 'cloud.weakness_search', 'cloud.public_code_check', 'cloud.attack_tests']
const PARTS = [
  { part: 'findings', path: '/security', heading: 'The list of findings' },
  { part: 'scanners', path: '/security/scanners', heading: 'Scanners that you have already' },
  { part: 'packages', path: '/security/packages', heading: 'A new weakness this morning' },
  { part: 'searches', path: '/searches', heading: 'Searches of a whole repository' },
  { part: 'publicCode', path: '/searches/public-code', heading: 'Passages of public code' },
  { part: 'attackTests', path: '/attack-tests', heading: 'Attack tests on a test system' },
]

test.beforeEach(async ({ org }) => {
  test.skip(!!STAGING_DIR(), 'it changes switches, which the staging run may not')
  for (const flag of FLAGS) await setFlag(flag, '--enabled', 'true', '--allow-org', org.slug)
})
test.afterEach(async ({ org }) => {
  for (const flag of FLAGS) await setFlag(flag, '--remove-allow-org', org.slug)
})

test('an Owner finds from each page what it does, what it costs and who sees what', async ({ page, org }) => {
  await signInAs(page, org.owner.email, '/unsubscribe')
  for (const { part, path, heading } of PARTS) {
    await page.goto(`/o/${org.slug}/agents${path}`)
    const link = page.locator(`[data-weak-code-guide="${part}"]`).getByText(en('web.weakCode.guide'), { exact: true })
    await link.scrollIntoViewIfNeeded()
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/guide-${part}.png` })
    const opened = page.context().waitForEvent('page')
    await link.click()
    const guide = await opened
    await expect(guide.getByRole('heading', { name: heading, exact: true })).toBeInViewport()
    if (part === 'findings') await expectNoSeriousViolations(guide)
    await guide.close()
  }
})
